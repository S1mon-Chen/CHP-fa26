package org.reins.se3353.se3353_15_mysqlmongodb.repository;

import org.reins.se3353.se3353_15_mysqlmongodb.entity.Person;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.util.List;

public interface PersonRepository extends JpaRepository<Person, Integer> {
    @Query("select person from Person person")
    List<Person> getPersons();
}

