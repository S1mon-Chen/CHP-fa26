package org.reins.se3353.se3353_15_mysqlmongodb.service;

import org.reins.se3353.se3353_15_mysqlmongodb.entity.Person;

public interface PersonService {
    Person findPersonById(Integer id);
}
