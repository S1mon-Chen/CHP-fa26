package org.reins.se3353.se3353_15_mysqlmongodb.dao;

import org.reins.se3353.se3353_15_mysqlmongodb.entity.Person;

public interface PersonDao {
    Person findOne(Integer id);

}
